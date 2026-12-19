package cn.algohub;

import org.springframework.boot.*;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.context.annotation.Bean;
import org.springframework.stereotype.Controller;
import org.springframework.web.bind.annotation.*;
import org.mybatis.spring.SqlSessionFactoryBean;
import org.mybatis.spring.annotation.MapperScan;
import org.apache.ibatis.annotations.*;
import javax.sql.DataSource;
import java.util.*;

@SpringBootApplication
@Controller
@MapperScan(basePackages="cn.algohub",annotationClass=Mapper.class)
public class Hub {
    public static void main(String[] args) {
        SpringApplication.run(Hub.class,args);
    }
    @Bean
    SqlSessionFactoryBean sqlSessionFactory(DataSource source){
        var factory=new SqlSessionFactoryBean();
        factory.setDataSource(source);
        return factory;
    }
    @GetMapping({"/","/login","/register","/profile","/profile/**","/admin","/admin/**","/contests","/contests/**","/problems","/problems/**","/problem/**","/submissions","/submissions/**","/lists","/lists/**","/ranking","/forbidden","/session-error","/account-status"})
    public String page(){return "forward:/index.html";}
}
@Mapper
interface ReportMapper {
    @Select("select cid,state,count(*) as total from registration group by cid,state order by cid,state")
    List<Map<String,Object>> counts();
    @Select("select uid,count(*) as sessions,sum(solved) as solved from training_record group by uid order by sum(solved) desc,uid")
    List<Map<String,Object>> training();
}
