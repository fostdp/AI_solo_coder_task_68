from flask import Flask, render_template, jsonify, request
from flask_cors import CORS
from flask_sqlalchemy import SQLAlchemy
from datetime import datetime, timedelta
import math

app = Flask(__name__)
CORS(app)
app.config['SQLALCHEMY_DATABASE_URI'] = 'sqlite:///equipment.db'
app.config['SQLALCHEMY_TRACK_MODIFICATIONS'] = False
db = SQLAlchemy(app)


class Device(db.Model):
    id = db.Column(db.Integer, primary_key=True)
    device_id = db.Column(db.String(50), unique=True, nullable=False)
    name = db.Column(db.String(100), nullable=False)
    model = db.Column(db.String(100), default='')
    description = db.Column(db.Text, default='')
    status = db.Column(db.String(20), default='available')
    current_borrower = db.Column(db.String(100), default='')
    default_borrow_days = db.Column(db.Integer, default=3)
    maintenance_cycle_days = db.Column(db.Integer, default=0)
    next_maintenance_date = db.Column(db.DateTime, nullable=True)
    last_maintenance_date = db.Column(db.DateTime, nullable=True)
    created_at = db.Column(db.DateTime, default=datetime.utcnow)
    updated_at = db.Column(db.DateTime, default=datetime.utcnow, onupdate=datetime.utcnow)


class BorrowLog(db.Model):
    id = db.Column(db.Integer, primary_key=True)
    device_id = db.Column(db.String(50), nullable=False)
    device_name = db.Column(db.String(100), nullable=False)
    borrower = db.Column(db.String(100), nullable=False)
    action = db.Column(db.String(20), nullable=False)
    timestamp = db.Column(db.DateTime, default=datetime.utcnow)
    borrow_time = db.Column(db.DateTime, nullable=True)
    expected_return_time = db.Column(db.DateTime, nullable=True)
    actual_return_time = db.Column(db.DateTime, nullable=True)
    is_overdue = db.Column(db.Boolean, default=False)
    overdue_hours = db.Column(db.Float, default=0.0)
    notes = db.Column(db.Text, default='')


class Reservation(db.Model):
    id = db.Column(db.Integer, primary_key=True)
    device_id = db.Column(db.String(50), nullable=False)
    device_name = db.Column(db.String(100), nullable=False)
    reserver = db.Column(db.String(100), nullable=False)
    start_time = db.Column(db.DateTime, nullable=False)
    end_time = db.Column(db.DateTime, nullable=False)
    status = db.Column(db.String(20), default='pending')
    created_at = db.Column(db.DateTime, default=datetime.utcnow)
    notes = db.Column(db.Text, default='')


class Notification(db.Model):
    id = db.Column(db.Integer, primary_key=True)
    type = db.Column(db.String(30), nullable=False)
    title = db.Column(db.String(200), nullable=False)
    message = db.Column(db.Text, default='')
    related_device_id = db.Column(db.String(50), nullable=True)
    related_device_name = db.Column(db.String(100), nullable=True)
    related_person = db.Column(db.String(100), nullable=True)
    is_read = db.Column(db.Boolean, default=False)
    is_dismissed = db.Column(db.Boolean, default=False)
    scheduled_time = db.Column(db.DateTime, nullable=True)
    created_at = db.Column(db.DateTime, default=datetime.utcnow)


class UserStat(db.Model):
    id = db.Column(db.Integer, primary_key=True)
    name = db.Column(db.String(100), unique=True, nullable=False)
    total_borrows = db.Column(db.Integer, default=0)
    total_returns = db.Column(db.Integer, default=0)
    overdue_count = db.Column(db.Integer, default=0)
    total_overdue_hours = db.Column(db.Float, default=0.0)
    is_high_risk = db.Column(db.Boolean, default=False)
    risk_level = db.Column(db.String(20), default='normal')
    last_overdue_at = db.Column(db.DateTime, nullable=True)
    created_at = db.Column(db.DateTime, default=datetime.utcnow)
    updated_at = db.Column(db.DateTime, default=datetime.utcnow, onupdate=datetime.utcnow)


with app.app_context():
    db.create_all()


@app.route('/')
def index():
    return render_template('index.html')


def generate_notifications():
    now = datetime.utcnow()
    
    devices = Device.query.all()
    for device in devices:
        if device.maintenance_cycle_days > 0 and device.next_maintenance_date:
            days_until = (device.next_maintenance_date - now).days
            if days_until <= 3 and days_until >= 0:
                existing = Notification.query.filter_by(
                    type='maintenance',
                    related_device_id=device.device_id,
                    is_dismissed=False
                ).first()
                if not existing:
                    notif = Notification(
                        type='maintenance',
                        title=f'设备保养提醒：{device.name}',
                        message=f'设备【{device.device_id} - {device.name}】将在 {days_until} 天后需要保养。保养周期：{device.maintenance_cycle_days}天',
                        related_device_id=device.device_id,
                        related_device_name=device.name,
                        scheduled_time=device.next_maintenance_date
                    )
                    db.session.add(notif)
    
    borrowed_logs = BorrowLog.query.filter_by(action='borrow').all()
    borrowed_device_ids = [log.device_id for log in borrowed_logs]
    
    active_borrows = []
    for device_id in set(borrowed_device_ids):
        device_logs = [l for l in borrowed_logs if l.device_id == device_id]
        device_logs.sort(key=lambda x: x.timestamp, reverse=True)
        latest_borrow = device_logs[0] if device_logs else None
        
        if latest_borrow:
            return_logs = BorrowLog.query.filter_by(
                device_id=device_id, action='return'
            ).filter(BorrowLog.timestamp > latest_borrow.timestamp).all()
            
            if not return_logs:
                active_borrows.append(latest_borrow)
    
    for borrow in active_borrows:
        if borrow.expected_return_time:
            hours_until = (borrow.expected_return_time - now).total_seconds() / 3600
            
            if hours_until <= 24 and hours_until > 0:
                existing = Notification.query.filter_by(
                    type='due_soon',
                    related_device_id=borrow.device_id,
                    related_person=borrow.borrower,
                    is_dismissed=False
                ).first()
                if not existing:
                    notif = Notification(
                        type='due_soon',
                        title=f'即将到期提醒：{borrow.device_name}',
                        message=f'设备【{borrow.device_id} - {borrow.device_name}】将于约 {int(hours_until)} 小时后到期。当前借用人：{borrow.borrower}',
                        related_device_id=borrow.device_id,
                        related_device_name=borrow.device_name,
                        related_person=borrow.borrower,
                        scheduled_time=borrow.expected_return_time
                    )
                    db.session.add(notif)
            
            if hours_until < 0:
                overdue_hours = abs(hours_until)
                existing = Notification.query.filter_by(
                    type='overdue',
                    related_device_id=borrow.device_id,
                    related_person=borrow.borrower,
                    is_dismissed=False
                ).first()
                if not existing:
                    notif = Notification(
                        type='overdue',
                        title=f'逾期提醒：{borrow.device_name}',
                        message=f'设备【{borrow.device_id} - {borrow.device_name}】已逾期 {int(overdue_hours)} 小时。借用人：{borrow.borrower}',
                        related_device_id=borrow.device_id,
                        related_device_name=borrow.device_name,
                        related_person=borrow.borrower,
                        scheduled_time=borrow.expected_return_time
                    )
                    db.session.add(notif)
    
    reservations = Reservation.query.filter(
        Reservation.status == 'pending',
        Reservation.start_time > now
    ).all()
    
    for res in reservations:
        hours_until = (res.start_time - now).total_seconds() / 3600
        if hours_until <= 2 and hours_until > 0:
            existing = Notification.query.filter_by(
                type='reservation',
                related_device_id=res.device_id,
                related_person=res.reserver,
                is_dismissed=False
            ).first()
            if not existing:
                notif = Notification(
                    type='reservation',
                    title=f'预约提醒：{res.device_name}',
                    message=f'设备【{res.device_id} - {res.device_name}】的预约将于约 {int(hours_until)} 小时后开始。预约人：{res.reserver}',
                    related_device_id=res.device_id,
                    related_device_name=res.device_name,
                    related_person=res.reserver,
                    scheduled_time=res.start_time
                )
                db.session.add(notif)
    
    try:
        db.session.commit()
    except:
        db.session.rollback()


def update_user_stat(name, is_borrow=False, is_return=False, is_overdue=False, overdue_hours=0):
    stat = UserStat.query.filter_by(name=name).first()
    
    if not stat:
        stat = UserStat(name=name)
        db.session.add(stat)
    
    if is_borrow:
        stat.total_borrows += 1
    
    if is_return:
        stat.total_returns += 1
    
    if is_overdue:
        stat.overdue_count += 1
        stat.total_overdue_hours += overdue_hours
        stat.last_overdue_at = datetime.utcnow()
    
    if stat.total_borrows > 0:
        overdue_rate = stat.overdue_count / stat.total_borrows
        if overdue_rate >= 0.5 or stat.overdue_count >= 3:
            stat.is_high_risk = True
            stat.risk_level = 'high'
        elif overdue_rate >= 0.3 or stat.overdue_count >= 2:
            stat.risk_level = 'medium'
        else:
            stat.is_high_risk = False
            stat.risk_level = 'low'
    
    try:
        db.session.commit()
    except:
        db.session.rollback()


@app.route('/api/devices', methods=['GET'])
def get_devices():
    generate_notifications()
    
    page = request.args.get('page', 1, type=int)
    per_page = request.args.get('per_page', 10, type=int)
    search = request.args.get('search', '', type=str)
    status_filter = request.args.get('status', '', type=str)
    
    query = Device.query
    if search:
        search_term = f'%{search}%'
        query = query.filter(
            db.or_(
                Device.device_id.ilike(search_term),
                Device.name.ilike(search_term),
                Device.model.ilike(search_term)
            )
        )
    
    if status_filter:
        query = query.filter_by(status=status_filter)
    
    total = query.count()
    total_pages = math.ceil(total / per_page) if per_page > 0 else 1
    
    pagination = query.order_by(Device.created_at.desc()).paginate(
        page=page, per_page=per_page, error_out=False
    )
    
    result = []
    for device in pagination.items:
        result.append({
            'id': device.id,
            'device_id': device.device_id,
            'name': device.name,
            'model': device.model,
            'description': device.description,
            'status': device.status,
            'current_borrower': device.current_borrower,
            'default_borrow_days': device.default_borrow_days,
            'maintenance_cycle_days': device.maintenance_cycle_days,
            'next_maintenance_date': device.next_maintenance_date.isoformat() + 'Z' if device.next_maintenance_date else None,
            'last_maintenance_date': device.last_maintenance_date.isoformat() + 'Z' if device.last_maintenance_date else None,
            'created_at': device.created_at.isoformat() + 'Z' if device.created_at else None,
            'updated_at': device.updated_at.isoformat() + 'Z' if device.updated_at else None
        })
    
    available = Device.query.filter_by(status='available').count()
    borrowed = Device.query.filter_by(status='borrowed').count()
    
    active_overdue_count = get_active_overdue_count()
    
    return jsonify({
        'devices': result,
        'pagination': {
            'page': page,
            'per_page': per_page,
            'total': total,
            'total_pages': total_pages
        },
        'stats': {
            'available': available,
            'borrowed': borrowed,
            'overdue': active_overdue_count
        }
    })


def get_active_overdue_count():
    now = datetime.utcnow()
    borrowed_logs = BorrowLog.query.filter_by(action='borrow').all()
    borrowed_device_ids = [log.device_id for log in borrowed_logs]
    
    count = 0
    for device_id in set(borrowed_device_ids):
        device_logs = [l for l in borrowed_logs if l.device_id == device_id]
        device_logs.sort(key=lambda x: x.timestamp, reverse=True)
        latest_borrow = device_logs[0] if device_logs else None
        
        if latest_borrow and latest_borrow.expected_return_time:
            return_logs = BorrowLog.query.filter_by(
                device_id=device_id, action='return'
            ).filter(BorrowLog.timestamp > latest_borrow.timestamp).all()
            
            if not return_logs and latest_borrow.expected_return_time < now:
                count += 1
    
    return count


@app.route('/api/devices/<int:id>', methods=['GET'])
def get_device(id):
    generate_notifications()
    
    device = Device.query.get_or_404(id)
    logs = BorrowLog.query.filter_by(device_id=device.device_id).order_by(BorrowLog.timestamp.desc()).limit(30).all()
    reservations = Reservation.query.filter_by(device_id=device.device_id).filter(
        Reservation.status.in_(['pending', 'confirmed'])
    ).order_by(Reservation.start_time.desc()).limit(10).all()
    
    logs_list = []
    for log in logs:
        logs_list.append({
            'id': log.id,
            'device_id': log.device_id,
            'device_name': log.device_name,
            'borrower': log.borrower,
            'action': log.action,
            'timestamp': log.timestamp.isoformat() + 'Z' if log.timestamp else None,
            'borrow_time': log.borrow_time.isoformat() + 'Z' if log.borrow_time else None,
            'expected_return_time': log.expected_return_time.isoformat() + 'Z' if log.expected_return_time else None,
            'actual_return_time': log.actual_return_time.isoformat() + 'Z' if log.actual_return_time else None,
            'is_overdue': log.is_overdue,
            'overdue_hours': log.overdue_hours,
            'notes': log.notes
        })
    
    res_list = []
    for res in reservations:
        res_list.append({
            'id': res.id,
            'device_id': res.device_id,
            'device_name': res.device_name,
            'reserver': res.reserver,
            'start_time': res.start_time.isoformat() + 'Z' if res.start_time else None,
            'end_time': res.end_time.isoformat() + 'Z' if res.end_time else None,
            'status': res.status,
            'created_at': res.created_at.isoformat() + 'Z' if res.created_at else None,
            'notes': res.notes
        })
    
    user_stat = None
    if device.current_borrower:
        stat = UserStat.query.filter_by(name=device.current_borrower).first()
        if stat:
            user_stat = {
                'name': stat.name,
                'total_borrows': stat.total_borrows,
                'overdue_count': stat.overdue_count,
                'is_high_risk': stat.is_high_risk,
                'risk_level': stat.risk_level
            }
    
    return jsonify({
        'device': {
            'id': device.id,
            'device_id': device.device_id,
            'name': device.name,
            'model': device.model,
            'description': device.description,
            'status': device.status,
            'current_borrower': device.current_borrower,
            'default_borrow_days': device.default_borrow_days,
            'maintenance_cycle_days': device.maintenance_cycle_days,
            'next_maintenance_date': device.next_maintenance_date.isoformat() + 'Z' if device.next_maintenance_date else None,
            'last_maintenance_date': device.last_maintenance_date.isoformat() + 'Z' if device.last_maintenance_date else None,
            'created_at': device.created_at.isoformat() + 'Z' if device.created_at else None,
            'updated_at': device.updated_at.isoformat() + 'Z' if device.updated_at else None
        },
        'logs': logs_list,
        'reservations': res_list,
        'current_borrower_stat': user_stat
    })


@app.route('/api/devices/search', methods=['GET'])
def search_device():
    generate_notifications()
    
    device_id = request.args.get('device_id', '')
    if not device_id:
        return jsonify({'error': '设备编号不能为空'}), 400
    
    device = Device.query.filter_by(device_id=device_id).first()
    if not device:
        return jsonify({'error': '设备不存在'}), 404
    
    logs = BorrowLog.query.filter_by(device_id=device.device_id).order_by(BorrowLog.timestamp.desc()).limit(30).all()
    reservations = Reservation.query.filter_by(device_id=device.device_id).filter(
        Reservation.status.in_(['pending', 'confirmed'])
    ).order_by(Reservation.start_time.desc()).limit(10).all()
    
    logs_list = []
    for log in logs:
        logs_list.append({
            'id': log.id,
            'device_id': log.device_id,
            'device_name': log.device_name,
            'borrower': log.borrower,
            'action': log.action,
            'timestamp': log.timestamp.isoformat() + 'Z' if log.timestamp else None,
            'borrow_time': log.borrow_time.isoformat() + 'Z' if log.borrow_time else None,
            'expected_return_time': log.expected_return_time.isoformat() + 'Z' if log.expected_return_time else None,
            'actual_return_time': log.actual_return_time.isoformat() + 'Z' if log.actual_return_time else None,
            'is_overdue': log.is_overdue,
            'overdue_hours': log.overdue_hours,
            'notes': log.notes
        })
    
    res_list = []
    for res in reservations:
        res_list.append({
            'id': res.id,
            'device_id': res.device_id,
            'device_name': res.device_name,
            'reserver': res.reserver,
            'start_time': res.start_time.isoformat() + 'Z' if res.start_time else None,
            'end_time': res.end_time.isoformat() + 'Z' if res.end_time else None,
            'status': res.status,
            'created_at': res.created_at.isoformat() + 'Z' if res.created_at else None,
            'notes': res.notes
        })
    
    user_stat = None
    if device.current_borrower:
        stat = UserStat.query.filter_by(name=device.current_borrower).first()
        if stat:
            user_stat = {
                'name': stat.name,
                'total_borrows': stat.total_borrows,
                'overdue_count': stat.overdue_count,
                'is_high_risk': stat.is_high_risk,
                'risk_level': stat.risk_level
            }
    
    return jsonify({
        'device': {
            'id': device.id,
            'device_id': device.device_id,
            'name': device.name,
            'model': device.model,
            'description': device.description,
            'status': device.status,
            'current_borrower': device.current_borrower,
            'default_borrow_days': device.default_borrow_days,
            'maintenance_cycle_days': device.maintenance_cycle_days,
            'next_maintenance_date': device.next_maintenance_date.isoformat() + 'Z' if device.next_maintenance_date else None,
            'last_maintenance_date': device.last_maintenance_date.isoformat() + 'Z' if device.last_maintenance_date else None,
            'created_at': device.created_at.isoformat() + 'Z' if device.created_at else None,
            'updated_at': device.updated_at.isoformat() + 'Z' if device.updated_at else None
        },
        'logs': logs_list,
        'reservations': res_list,
        'current_borrower_stat': user_stat
    })


@app.route('/api/devices', methods=['POST'])
def create_device():
    data = request.json
    if not data.get('device_id') or not data.get('name'):
        return jsonify({'error': '设备编号和名称不能为空'}), 400
    
    existing = Device.query.filter_by(device_id=data['device_id']).first()
    if existing:
        return jsonify({'error': '设备编号已存在'}), 400
    
    default_borrow_days = data.get('default_borrow_days', 3)
    maintenance_cycle_days = data.get('maintenance_cycle_days', 0)
    
    next_maintenance_date = None
    if maintenance_cycle_days > 0:
        next_maintenance_date = datetime.utcnow() + timedelta(days=maintenance_cycle_days)
    
    device = Device(
        device_id=data['device_id'],
        name=data['name'],
        model=data.get('model', ''),
        description=data.get('description', ''),
        default_borrow_days=default_borrow_days,
        maintenance_cycle_days=maintenance_cycle_days,
        next_maintenance_date=next_maintenance_date
    )
    db.session.add(device)
    db.session.commit()
    
    return jsonify({
        'id': device.id,
        'device_id': device.device_id,
        'name': device.name,
        'model': device.model,
        'description': device.description,
        'status': device.status,
        'default_borrow_days': device.default_borrow_days,
        'maintenance_cycle_days': device.maintenance_cycle_days
    }), 201


@app.route('/api/devices/<int:id>', methods=['PUT'])
def update_device(id):
    device = Device.query.get_or_404(id)
    data = request.json
    
    if 'name' in data:
        device.name = data['name']
    if 'model' in data:
        device.model = data['model']
    if 'description' in data:
        device.description = data['description']
    if 'default_borrow_days' in data:
        device.default_borrow_days = data['default_borrow_days']
    
    if 'maintenance_cycle_days' in data:
        old_cycle = device.maintenance_cycle_days
        new_cycle = data['maintenance_cycle_days']
        device.maintenance_cycle_days = new_cycle
        
        if new_cycle > 0 and (old_cycle != new_cycle or not device.next_maintenance_date):
            if device.last_maintenance_date:
                device.next_maintenance_date = device.last_maintenance_date + timedelta(days=new_cycle)
            else:
                device.next_maintenance_date = datetime.utcnow() + timedelta(days=new_cycle)
    
    if 'perform_maintenance' in data and data['perform_maintenance']:
        device.last_maintenance_date = datetime.utcnow()
        if device.maintenance_cycle_days > 0:
            device.next_maintenance_date = device.last_maintenance_date + timedelta(days=device.maintenance_cycle_days)
    
    db.session.commit()
    return jsonify({'message': '设备更新成功'})


@app.route('/api/devices/<int:id>', methods=['DELETE'])
def delete_device(id):
    device = Device.query.get_or_404(id)
    db.session.delete(device)
    db.session.commit()
    return jsonify({'message': '设备删除成功'})


def check_reservation_conflict(device_id, start_time, end_time, exclude_reservation_id=None):
    query = Reservation.query.filter(
        Reservation.device_id == device_id,
        Reservation.status.in_(['pending', 'confirmed']),
        db.or_(
            db.and_(Reservation.start_time <= end_time, Reservation.end_time >= start_time)
        )
    )
    
    if exclude_reservation_id:
        query = query.filter(Reservation.id != exclude_reservation_id)
    
    return query.first() is not None


@app.route('/api/reservations', methods=['POST'])
def create_reservation():
    try:
        data = request.json
        device_id = data.get('device_id', '')
        reserver = data.get('reserver', '').strip()
        start_time_str = data.get('start_time', '')
        end_time_str = data.get('end_time', '')
        
        if not all([device_id, reserver, start_time_str, end_time_str]):
            return jsonify({'error': '请填写完整的预约信息'}), 400
        
        try:
            if start_time_str.endswith('Z'):
                start_time = datetime.fromisoformat(start_time_str.replace('Z', '+00:00'))
            else:
                start_time = datetime.fromisoformat(start_time_str)
            
            if end_time_str.endswith('Z'):
                end_time = datetime.fromisoformat(end_time_str.replace('Z', '+00:00'))
            else:
                end_time = datetime.fromisoformat(end_time_str)
        except:
            return jsonify({'error': '时间格式无效'}), 400
        
        now = datetime.utcnow()
        if start_time < now:
            return jsonify({'error': '预约开始时间不能早于当前时间'}), 400
        
        if end_time <= start_time:
            return jsonify({'error': '结束时间必须晚于开始时间'}), 400
        
        device = Device.query.filter_by(device_id=device_id).first()
        if not device:
            return jsonify({'error': '设备不存在'}), 404
        
        if check_reservation_conflict(device_id, start_time, end_time):
            return jsonify({'error': '该时间段已被预约，请选择其他时间段'}), 400
        
        reservation = Reservation(
            device_id=device_id,
            device_name=device.name,
            reserver=reserver,
            start_time=start_time,
            end_time=end_time,
            status='pending',
            notes=data.get('notes', '')
        )
        
        db.session.add(reservation)
        db.session.commit()
        
        return jsonify({
            'message': '预约成功',
            'reservation': {
                'id': reservation.id,
                'device_id': reservation.device_id,
                'device_name': reservation.device_name,
                'reserver': reservation.reserver,
                'start_time': reservation.start_time.isoformat() + 'Z',
                'end_time': reservation.end_time.isoformat() + 'Z',
                'status': reservation.status
            }
        }), 201
    except Exception as e:
        db.session.rollback()
        return jsonify({'error': f'预约失败: {str(e)}'}), 500


@app.route('/api/reservations/<int:id>', methods=['PUT'])
def update_reservation(id):
    reservation = Reservation.query.get_or_404(id)
    data = request.json
    
    if 'status' in data:
        new_status = data['status']
        if new_status in ['pending', 'confirmed', 'cancelled', 'completed']:
            reservation.status = new_status
    
    if 'notes' in data:
        reservation.notes = data['notes']
    
    db.session.commit()
    return jsonify({'message': '预约更新成功'})


@app.route('/api/reservations/<int:id>', methods=['DELETE'])
def cancel_reservation(id):
    reservation = Reservation.query.get_or_404(id)
    reservation.status = 'cancelled'
    db.session.commit()
    return jsonify({'message': '预约已取消'})


@app.route('/api/reservations', methods=['GET'])
def get_reservations():
    generate_notifications()
    
    device_id = request.args.get('device_id', '')
    status = request.args.get('status', '')
    page = request.args.get('page', 1, type=int)
    per_page = request.args.get('per_page', 20, type=int)
    
    query = Reservation.query
    
    if device_id:
        query = query.filter_by(device_id=device_id)
    
    if status:
        query = query.filter_by(status=status)
    else:
        query = query.filter(Reservation.status.in_(['pending', 'confirmed']))
    
    total = query.count()
    total_pages = math.ceil(total / per_page) if per_page > 0 else 1
    
    pagination = query.order_by(Reservation.start_time.desc()).paginate(
        page=page, per_page=per_page, error_out=False
    )
    
    result = []
    for res in pagination.items:
        result.append({
            'id': res.id,
            'device_id': res.device_id,
            'device_name': res.device_name,
            'reserver': res.reserver,
            'start_time': res.start_time.isoformat() + 'Z' if res.start_time else None,
            'end_time': res.end_time.isoformat() + 'Z' if res.end_time else None,
            'status': res.status,
            'created_at': res.created_at.isoformat() + 'Z' if res.created_at else None,
            'notes': res.notes
        })
    
    return jsonify({
        'reservations': result,
        'pagination': {
            'page': page,
            'per_page': per_page,
            'total': total,
            'total_pages': total_pages
        }
    })


def is_device_reserved(device_id, check_time=None):
    if check_time is None:
        check_time = datetime.utcnow()
    
    conflicting = Reservation.query.filter(
        Reservation.device_id == device_id,
        Reservation.status.in_(['pending', 'confirmed']),
        Reservation.start_time <= check_time,
        Reservation.end_time >= check_time
    ).first()
    
    return conflicting is not None, conflicting


@app.route('/api/borrow/<int:id>', methods=['POST'])
def borrow_device(id):
    try:
        data = request.json
        borrower = data.get('borrower', '').strip()
        
        if not borrower:
            return jsonify({'error': '借用人不能为空'}), 400
        
        device = db.session.query(Device).filter_by(id=id).with_for_update().first()
        
        if not device:
            return jsonify({'error': '设备不存在'}), 404
        
        if device.status == 'borrowed':
            return jsonify({'error': '设备已被借出', 'current_borrower': device.current_borrower}), 400
        
        now = datetime.utcnow()
        reserved, reservation = is_device_reserved(device.device_id, now)
        if reserved:
            if reservation.reserver != borrower:
                return jsonify({
                    'error': f'该设备当前时段已被 {reservation.reserver} 预约',
                    'reserved_by': reservation.reserver
                }), 400
        
        borrow_time = now
        expected_return_time = borrow_time + timedelta(days=device.default_borrow_days)
        
        device.status = 'borrowed'
        device.current_borrower = borrower
        device.updated_at = now
        
        log = BorrowLog(
            device_id=device.device_id,
            device_name=device.name,
            borrower=borrower,
            action='borrow',
            timestamp=now,
            borrow_time=borrow_time,
            expected_return_time=expected_return_time,
            notes=data.get('notes', '')
        )
        
        db.session.add(log)
        db.session.commit()
        
        update_user_stat(borrower, is_borrow=True)
        
        return jsonify({
            'message': '设备借出成功',
            'device_id': device.device_id,
            'borrower': borrower,
            'expected_return_time': expected_return_time.isoformat() + 'Z',
            'default_borrow_days': device.default_borrow_days
        })
    except Exception as e:
        db.session.rollback()
        return jsonify({'error': f'操作失败: {str(e)}'}), 500


@app.route('/api/return/<int:id>', methods=['POST'])
def return_device(id):
    try:
        device = db.session.query(Device).filter_by(id=id).with_for_update().first()
        
        if not device:
            return jsonify({'error': '设备不存在'}), 404
        
        if device.status == 'available':
            return jsonify({'error': '设备已在库中'}), 400
        
        borrower = device.current_borrower
        now = datetime.utcnow()
        
        borrow_logs = BorrowLog.query.filter_by(
            device_id=device.device_id,
            borrower=borrower,
            action='borrow'
        ).order_by(BorrowLog.timestamp.desc()).all()
        
        latest_borrow = None
        for log in borrow_logs:
            return_logs = BorrowLog.query.filter_by(
                device_id=device.device_id,
                action='return'
            ).filter(BorrowLog.timestamp > log.timestamp).all()
            
            if not return_logs:
                latest_borrow = log
                break
        
        is_overdue = False
        overdue_hours = 0.0
        
        if latest_borrow and latest_borrow.expected_return_time:
            if now > latest_borrow.expected_return_time:
                is_overdue = True
                overdue_hours = (now - latest_borrow.expected_return_time).total_seconds() / 3600
        
        device.status = 'available'
        device.current_borrower = ''
        device.updated_at = now
        
        return_log = BorrowLog(
            device_id=device.device_id,
            device_name=device.name,
            borrower=borrower,
            action='return',
            timestamp=now,
            actual_return_time=now,
            is_overdue=is_overdue,
            overdue_hours=overdue_hours
        )
        
        db.session.add(return_log)
        db.session.commit()
        
        update_user_stat(borrower, is_return=True, is_overdue=is_overdue, overdue_hours=overdue_hours)
        
        return jsonify({
            'message': '设备归还成功',
            'device_id': device.device_id,
            'borrower': borrower,
            'is_overdue': is_overdue,
            'overdue_hours': round(overdue_hours, 2)
        })
    except Exception as e:
        db.session.rollback()
        return jsonify({'error': f'操作失败: {str(e)}'}), 500


@app.route('/api/notifications', methods=['GET'])
def get_notifications():
    generate_notifications()
    
    page = request.args.get('page', 1, type=int)
    per_page = request.args.get('per_page', 50, type=int)
    unread_only = request.args.get('unread_only', 'false').lower() == 'true'
    not_dismissed = request.args.get('not_dismissed', 'true').lower() == 'true'
    
    query = Notification.query
    
    if unread_only:
        query = query.filter_by(is_read=False)
    
    if not_dismissed:
        query = query.filter_by(is_dismissed=False)
    
    total = query.count()
    total_pages = math.ceil(total / per_page) if per_page > 0 else 1
    
    pagination = query.order_by(Notification.created_at.desc()).paginate(
        page=page, per_page=per_page, error_out=False
    )
    
    result = []
    for notif in pagination.items:
        result.append({
            'id': notif.id,
            'type': notif.type,
            'title': notif.title,
            'message': notif.message,
            'related_device_id': notif.related_device_id,
            'related_device_name': notif.related_device_name,
            'related_person': notif.related_person,
            'is_read': notif.is_read,
            'is_dismissed': notif.is_dismissed,
            'scheduled_time': notif.scheduled_time.isoformat() + 'Z' if notif.scheduled_time else None,
            'created_at': notif.created_at.isoformat() + 'Z' if notif.created_at else None
        })
    
    unread_count = Notification.query.filter_by(is_read=False, is_dismissed=False).count()
    
    return jsonify({
        'notifications': result,
        'pagination': {
            'page': page,
            'per_page': per_page,
            'total': total,
            'total_pages': total_pages
        },
        'unread_count': unread_count
    })


@app.route('/api/notifications/<int:id>/read', methods=['POST'])
def mark_notification_read(id):
    notif = Notification.query.get_or_404(id)
    notif.is_read = True
    db.session.commit()
    return jsonify({'message': '已标记为已读'})


@app.route('/api/notifications/<int:id>/dismiss', methods=['POST'])
def dismiss_notification(id):
    notif = Notification.query.get_or_404(id)
    notif.is_dismissed = True
    db.session.commit()
    return jsonify({'message': '已取消通知'})


@app.route('/api/notifications/read-all', methods=['POST'])
def read_all_notifications():
    Notification.query.filter_by(is_read=False).update({'is_read': True})
    db.session.commit()
    return jsonify({'message': '已全部标记为已读'})


@app.route('/api/overdue-list', methods=['GET'])
def get_overdue_list():
    generate_notifications()
    
    now = datetime.utcnow()
    borrowed_logs = BorrowLog.query.filter_by(action='borrow').all()
    borrowed_device_ids = [log.device_id for log in borrowed_logs]
    
    overdue_list = []
    
    for device_id in set(borrowed_device_ids):
        device_logs = [l for l in borrowed_logs if l.device_id == device_id]
        device_logs.sort(key=lambda x: x.timestamp, reverse=True)
        latest_borrow = device_logs[0] if device_logs else None
        
        if latest_borrow:
            return_logs = BorrowLog.query.filter_by(
                device_id=device_id, action='return'
            ).filter(BorrowLog.timestamp > latest_borrow.timestamp).all()
            
            if not return_logs and latest_borrow.expected_return_time:
                if latest_borrow.expected_return_time < now:
                    overdue_hours = (now - latest_borrow.expected_return_time).total_seconds() / 3600
                    
                    user_stat = UserStat.query.filter_by(name=latest_borrow.borrower).first()
                    
                    overdue_list.append({
                        'device_id': latest_borrow.device_id,
                        'device_name': latest_borrow.device_name,
                        'borrower': latest_borrow.borrower,
                        'borrow_time': latest_borrow.borrow_time.isoformat() + 'Z' if latest_borrow.borrow_time else None,
                        'expected_return_time': latest_borrow.expected_return_time.isoformat() + 'Z' if latest_borrow.expected_return_time else None,
                        'overdue_hours': round(overdue_hours, 2),
                        'overdue_days': round(overdue_hours / 24, 1),
                        'user_risk': user_stat.risk_level if user_stat else 'normal',
                        'user_overdue_count': user_stat.overdue_count if user_stat else 0
                    })
    
    overdue_list.sort(key=lambda x: x['overdue_hours'], reverse=True)
    
    return jsonify({
        'overdue_list': overdue_list,
        'total_overdue': len(overdue_list)
    })


@app.route('/api/user-stats', methods=['GET'])
def get_user_stats():
    page = request.args.get('page', 1, type=int)
    per_page = request.args.get('per_page', 50, type=int)
    high_risk_only = request.args.get('high_risk_only', 'false').lower() == 'true'
    
    query = UserStat.query
    
    if high_risk_only:
        query = query.filter_by(is_high_risk=True)
    
    total = query.count()
    total_pages = math.ceil(total / per_page) if per_page > 0 else 1
    
    pagination = query.order_by(UserStat.overdue_count.desc()).paginate(
        page=page, per_page=per_page, error_out=False
    )
    
    result = []
    for stat in pagination.items:
        overdue_rate = stat.overdue_count / stat.total_borrows if stat.total_borrows > 0 else 0
        result.append({
            'name': stat.name,
            'total_borrows': stat.total_borrows,
            'total_returns': stat.total_returns,
            'overdue_count': stat.overdue_count,
            'total_overdue_hours': round(stat.total_overdue_hours, 2),
            'overdue_rate': round(overdue_rate, 2),
            'is_high_risk': stat.is_high_risk,
            'risk_level': stat.risk_level,
            'last_overdue_at': stat.last_overdue_at.isoformat() + 'Z' if stat.last_overdue_at else None
        })
    
    return jsonify({
        'user_stats': result,
        'pagination': {
            'page': page,
            'per_page': per_page,
            'total': total,
            'total_pages': total_pages
        }
    })


@app.route('/api/maintenance-reminders', methods=['GET'])
def get_maintenance_reminders():
    generate_notifications()
    
    now = datetime.utcnow()
    devices = Device.query.filter(
        Device.maintenance_cycle_days > 0,
        Device.next_maintenance_date.isnot(None)
    ).all()
    
    reminders = []
    for device in devices:
        days_until = (device.next_maintenance_date - now).days
        
        if days_until <= 7:
            reminders.append({
                'device_id': device.device_id,
                'device_name': device.name,
                'model': device.model,
                'maintenance_cycle_days': device.maintenance_cycle_days,
                'next_maintenance_date': device.next_maintenance_date.isoformat() + 'Z' if device.next_maintenance_date else None,
                'last_maintenance_date': device.last_maintenance_date.isoformat() + 'Z' if device.last_maintenance_date else None,
                'days_until': days_until,
                'is_overdue': days_until < 0,
                'days_overdue': abs(days_until) if days_until < 0 else 0
            })
    
    reminders.sort(key=lambda x: x['days_until'])
    
    return jsonify({
        'reminders': reminders,
        'total': len(reminders),
        'overdue_count': sum(1 for r in reminders if r['is_overdue'])
    })


if __name__ == '__main__':
    app.run(debug=True, host='0.0.0.0', port=5000)
